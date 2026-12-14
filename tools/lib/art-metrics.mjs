// Art ladder (AR-01..AR-08): measurable regression checks and ladder steps. Pure functions plus a minimal PNG codec (8-bit RGB/RGBA, no interlace).
import { approvedCorrection } from './tracks.mjs';
import zlib from 'node:zlib';

export const IOU_MIN = 0.97;
/** Alpha-mask IoU outside the edit region. Masks: Uint8 arrays (0/1); edit: Set of indices excluded. */
export function iou(a, b, edit = new Set()) {
  let inter = 0, uni = 0;
  for (let i = 0; i < a.length; i++) { if (edit.has(i)) continue; const x = a[i] ? 1 : 0, y = b[i] ? 1 : 0; inter += x & y; uni += x | y; }
  return uni === 0 ? 1 : inter / uni;
}
export const silhouetteWorse = (v) => v < IOU_MIN;
/** Boundary: strictly more than 10% more semi-transparent edge pixels is worse (integer math, no float edge). */
export const fringeWorse = (before, after) => after * 100 > before * 110;
export const deltaEWorse = (before, after) => after - before > 6;
/** CIE76 mean nearest-palette delta E over Lab colours. */
export function meanNearestDeltaE(labs, palette) {
  if (!labs.length) return 0;
  let s = 0;
  for (const c of labs) s += Math.min(...palette.map((p) => Math.hypot(c[0] - p[0], c[1] - p[1], c[2] - p[2])));
  return s / labs.length;
}
/** Fake transparency: an opaque image whose pixels alternate between two light greys in a block grid. */
export function detectCheckerboard(img, block = 8) {
  const { width: w, height: h, data, channels } = img;
  if (w < block * 2 || h < block * 2) return false;
  const px = (x, y) => { const o = (y * w + x) * channels; return [data[o], data[o + 1], data[o + 2], channels === 4 ? data[o + 3] : 255]; };
  const grey = (p) => p[3] === 255 && Math.abs(p[0] - p[1]) < 6 && Math.abs(p[1] - p[2]) < 6 && p[0] >= 180;
  let ok = 0, n = 0;
  for (let y = 0; y + block <= h; y += block) for (let x = 0; x + block <= w; x += block) {
    const p = px(x, y);
    n++;
    if (!grey(p)) continue;
    const q = x + block < w ? px(x + block, y) : null;
    if (q && grey(q) && Math.abs(p[0] - q[0]) >= 20) ok++;
  }
  return n > 0 && ok / n > 0.4;
}
/** AR-03 decision. The fake-transparency finding is recorded first, before any fallback, because an RGB PNG that paints a
 *  checkerboard is exactly the failure. 'measured' requires at least one actual measurement; otherwise the result is 'judged'
 *  with the 4-item checklist (palette, line weight, shading, proportion) and names what was missing. */
export function regression({ format = 'png', hasAlpha = true, iouValue, fringe, deltaE, checkerboard = false, checklistBefore = {}, checklistAfter = {} }) {
  const reasons = [];
  if (checkerboard) reasons.push('fake-transparency');
  for (const k of ['palette', 'lineWeight', 'shading', 'proportion']) if (checklistBefore[k] !== false && checklistAfter[k] === false) reasons.push('style:' + k);
  if (format !== 'png' || !hasAlpha) return { mode: 'judged', worse: reasons.length > 0, reasons, missing: format !== 'png' ? 'not a PNG' : 'no alpha channel' };
  const measured = [];
  if (Number.isFinite(iouValue)) { measured.push('iou'); if (silhouetteWorse(iouValue)) reasons.push('silhouette'); }
  if (fringe && Number.isFinite(fringe.before) && Number.isFinite(fringe.after)) { measured.push('fringe'); if (fringeWorse(fringe.before, fringe.after)) reasons.push('boundary'); }
  if (deltaE && Number.isFinite(deltaE.before) && Number.isFinite(deltaE.after)) { measured.push('delta-e'); if (deltaEWorse(deltaE.before, deltaE.after)) reasons.push('palette-delta-e'); }
  if (!measured.length) return { mode: 'judged', worse: reasons.length > 0, reasons, missing: 'no metric could be computed' };
  return { mode: 'measured', worse: reasons.length > 0, reasons, measured };
}
/** Semi-transparent edge pixels: alpha 1-254 within 2 px of an opaque/transparent boundary. */
export function fringeCount(img) {
  const { width: w, height: h, data } = img, a = (x, y) => data[(y * w + x) * 4 + 3];
  let n = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const v = a(x, y);
    if (v === 0 || v === 255) continue;
    let edge = false;
    for (let dy = -2; dy <= 2 && !edge; dy++) for (let dx = -2; dx <= 2 && !edge; dx++) { const xx = x + dx, yy = y + dy; if (xx >= 0 && yy >= 0 && xx < w && yy < h && (a(xx, yy) === 0) !== (v === 0)) edge = a(xx, yy) === 0; }
    if (edge) n++;
  }
  return n;
}
/** End-to-end AR-03 on encoded files: decode, detect fake transparency, measure IoU and fringe when both are same-size RGBA PNGs. */
export function assess(bestBuf, candBuf, { edit = new Set(), deltaE, checklistBefore = {}, checklistAfter = {} } = {}) {
  const best = classifyImage(bestBuf), cand = classifyImage(candBuf);
  const checkerboard = !!(cand.img && detectCheckerboard(cand.img));
  const both = best.hasAlpha && cand.hasAlpha && best.img.width === cand.img.width && best.img.height === cand.img.height;
  return regression({ format: cand.format, hasAlpha: cand.hasAlpha, checkerboard, checklistBefore, checklistAfter, deltaE,
    ...(both ? { iouValue: iou(alphaMask(best.img), alphaMask(cand.img), edit), fringe: { before: fringeCount(best.img), after: fringeCount(cand.img) } } : {}) });
}
/** AR-01: a worse result reverts to the best version at once; the best hash never changes on a worse step. */
export function retain(art, result) {
  if (result.worse) return { ...art, restored: art.bestSha256 };
  return { ...art, bestSha256: result.sha256, bestRevision: result.revision };
}
/** AR-05 pre-step-2 resolution. */
export function step2Ready(cfg, { ownerModel, waitingQuota = [], caps = {}, route = 'primary' }) {
  const c = route === 'backup' ? approvedCorrection(cfg) : cfg.artCorrection;
  if (!c) return { value: false, reason: 'artCorrection null', choices: ['partial-edit', 'skip-to-step-3', 'stop'] };
  // v3.1 (V31_PLAN 3.4): the correction cell is the artCorrection object itself ({provider, model, effort})
  const r = c.model && c.effort ? { model: c.model, effort: c.effort } : null;
  const no = (reason) => ({ value: false, reason, choices: ['partial-edit', 'skip-to-step-3', 'stop'] });
  if (route === 'backup' && !ownerModel) return no('owner model missing');
  if (!r) return no('correction cell missing');
  if (r.model === ownerModel) return no('correction model equals the current owner model');
  if (waitingQuota.includes(c.provider)) return no('correction provider waiting on quota');
  for (const k of ['code.exec', 'image.view']) if (!['observed', 'declared'].includes(caps[k])) return no(k + ' not available in the correction roleHome');
  return { value: true, reason: 'ready' };
}
export const step3Tier = (t) => (t === 'S' ? 'M' : 'L');
/** AR-04/AR-07 ladder transition after a failed step. */
export function nextStep(art, { step2 }) {
  if (art.step === 1) return step2.value ? { step: 2 } : { step: 'pause', choices: step2.choices, paidOps: 0 };
  if (art.step === 2) return { step: 3, tier: step3Tier(art.tier), regenerations: 1 };
  if (art.step === 3) return { step: 4, deliver: ['best version', 'defect list'], choices: ['manual fix', 'relaxed criteria', 'placeholder first'] };
  return { step: 4 };
}
/** K2 / AR-06: apply a result only when its inputRevision equals the current preimage hash. */
export const applyResult = (op, currentRevision) => (op.inputRevision === currentRevision ? 'apply' : 'stale');

// ---- minimal PNG codec (tests and AR-03 metrics) ----
const SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const crcTable = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (b) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type, 'latin1'), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc32(td)); return Buffer.concat([len, td, c]); };
export function encodePng({ width, height, channels, data }) {
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = channels === 4 ? 6 : 2;
  const raw = Buffer.alloc((width * channels + 1) * height);
  for (let y = 0; y < height; y++) Buffer.from(data.buffer, data.byteOffset + y * width * channels, width * channels).copy(raw, y * (width * channels + 1) + 1);
  return Buffer.concat([SIG, chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
export function decodePng(buf) {
  if (!buf.subarray(0, 8).equals(SIG)) return null;
  let o = 8, w, h, ct, idat = [];
  while (o < buf.length) {
    const len = buf.readUInt32BE(o), type = buf.toString('latin1', o + 4, o + 8), d = buf.subarray(o + 8, o + 8 + len);
    if (type === 'IHDR') { w = d.readUInt32BE(0); h = d.readUInt32BE(4); if (d[8] !== 8 || d[12] !== 0) return null; ct = d[9]; }
    else if (type === 'IDAT') idat.push(d);
    o += 12 + len;
  }
  if (ct !== 6 && ct !== 2) return null;
  const ch = ct === 6 ? 4 : 3, stride = w * ch, raw = zlib.inflateSync(Buffer.concat(idat)), out = new Uint8Array(stride * h);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x++) {
      const a = x >= ch ? out[y * stride + x - ch] : 0, b = y > 0 ? out[(y - 1) * stride + x] : 0, c = x >= ch && y > 0 ? out[(y - 1) * stride + x - ch] : 0;
      const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
      const pred = f === 0 ? 0 : f === 1 ? a : f === 2 ? b : f === 3 ? (a + b) >> 1 : pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      out[y * stride + x] = (line[x] + pred) & 255;
    }
  }
  return { width: w, height: h, channels: ch, data: out };
}
export const alphaMask = (img) => { const m = new Uint8Array(img.width * img.height); if (img.channels !== 4) return null; for (let i = 0; i < m.length; i++) m[i] = img.data[i * 4 + 3] > 0 ? 1 : 0; return m; };
/** Classify an input file for AR-03: PNG with alpha is measured; anything else (JPEG, RGB PNG) is judged. */
export function classifyImage(buf) {
  const img = decodePng(buf);
  if (!img) return { format: buf.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])) ? 'jpeg' : 'unknown', hasAlpha: false };
  return { format: 'png', hasAlpha: img.channels === 4, img };
}
