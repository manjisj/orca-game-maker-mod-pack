// schema-lite: the JSON Schema 2020-12 subset the v3.0 and v3.1 candidates rely on (exact port of design/tools-check/schema-lite.cjs; v3.1 adds contains).
// Annotations accepted and ignored: $schema, $id, title, description, $comment, $defs. Any other unknown keyword is a load-time error.
// Gate 3 r2 #5/#6: every keyword and property lookup is an own-property lookup (hasOwn), so an instance key such as "toString", "constructor",
// "valueOf" or "__proto__" is never mistaken for a declared property; boolean subschemas (true passes, false fails) work at every position,
// including items, contains (contains: false rejects every array, contains: true needs one item), propertyNames, if and then.
import fs from 'node:fs';
import path from 'node:path';
import { TOOL_ROOT } from './paths.mjs';

const hasOwn = (o, k) => o !== null && typeof o === 'object' && Object.prototype.hasOwnProperty.call(o, k);
const has = (s, k) => hasOwn(s, k) && s[k] !== undefined;
const ANN = new Set(['$schema', '$id', 'title', 'description', '$comment', '$defs']);
const KW = new Set(['type', 'const', 'enum', 'required', 'properties', 'additionalProperties', 'propertyNames', 'minProperties', 'maxProperties',
  'items', 'contains', 'minItems', 'maxItems', 'uniqueItems', 'minLength', 'maxLength', 'pattern', 'minimum', 'maximum', 'oneOf', 'allOf', 'if', 'then', '$ref']);

export function lint(s, p = '#') {
  if (typeof s === 'boolean') return;
  if (!s || typeof s !== 'object') throw new Error('bad schema at ' + p);
  for (const k of Object.keys(s)) if (!ANN.has(k) && !KW.has(k)) throw new Error('unsupported keyword ' + k + ' at ' + p);
  if (hasOwn(s, 'then') && !hasOwn(s, 'if')) throw new Error('then without if at ' + p);
  for (const k of ['properties', '$defs']) if (has(s, k)) for (const [n, v] of Object.entries(s[k])) lint(v, p + '/' + k + '/' + n);
  for (const k of ['additionalProperties', 'propertyNames', 'items', 'contains', 'if', 'then']) if (has(s, k)) lint(s[k], p + '/' + k);
  for (const k of ['oneOf', 'allOf']) if (has(s, k)) s[k].forEach((v, i) => lint(v, p + '/' + k + '/' + i));
}
const typeOf = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : Number.isInteger(v) ? 'integer' : typeof v);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function v(root, s, x, p, errs) {
  if (s === true) return;
  if (s === false) { errs.push(p + ': false schema'); return; }
  if (has(s, '$ref')) {
    const name = s.$ref.replace(/^#\/\$defs\//, '');
    if (!hasOwn(root.$defs, name)) throw new Error('unresolved ' + s.$ref);
    v(root, root.$defs[name], x, p, errs);
  }
  if (has(s, 'type')) {
    const ts = [].concat(s.type), t = typeOf(x);
    if (!ts.some((y) => y === t || (y === 'number' && t === 'integer'))) { errs.push(p + ': type ' + t + ' not ' + ts); return; }
  }
  if (hasOwn(s, 'const') && !same(s.const, x)) errs.push(p + ': const');
  if (has(s, 'enum') && !s.enum.some((e) => same(e, x))) errs.push(p + ': enum ' + JSON.stringify(x));
  if (typeof x === 'string') {
    if (s.minLength != null && x.length < s.minLength) errs.push(p + ': minLength');
    if (s.maxLength != null && x.length > s.maxLength) errs.push(p + ': maxLength');
    if (has(s, 'pattern') && !new RegExp(s.pattern, 'u').test(x)) errs.push(p + ': pattern');
  }
  if (typeof x === 'number') {
    if (s.minimum != null && x < s.minimum) errs.push(p + ': minimum');
    if (s.maximum != null && x > s.maximum) errs.push(p + ': maximum');
  }
  if (Array.isArray(x)) {
    if (s.minItems != null && x.length < s.minItems) errs.push(p + ': minItems');
    if (s.maxItems != null && x.length > s.maxItems) errs.push(p + ': maxItems');
    if (s.uniqueItems === true && new Set(x.map((i) => JSON.stringify(i))).size !== x.length) errs.push(p + ': uniqueItems');
    if (has(s, 'items')) x.forEach((i, n) => v(root, s.items, i, p + '/' + n, errs));
    if (has(s, 'contains') && !x.some((i) => { const e = []; v(root, s.contains, i, p, e); return e.length === 0; })) errs.push(p + ': contains');
  }
  if (x && typeof x === 'object' && !Array.isArray(x)) {
    const ks = Object.keys(x);
    if (has(s, 'required')) for (const r of s.required) if (!hasOwn(x, r)) errs.push(p + ': required ' + r);
    if (s.minProperties != null && ks.length < s.minProperties) errs.push(p + ': minProperties');
    if (s.maxProperties != null && ks.length > s.maxProperties) errs.push(p + ': maxProperties');
    for (const k of ks) {
      if (has(s, 'propertyNames')) v(root, s.propertyNames, k, p + '/<' + k + '>', errs);
      if (hasOwn(s.properties, k)) v(root, s.properties[k], x[k], p + '/' + k, errs);
      else if (s.additionalProperties === false) errs.push(p + ': additional ' + k);
      else if (has(s, 'additionalProperties')) v(root, s.additionalProperties, x[k], p + '/' + k, errs);
    }
  }
  if (has(s, 'allOf')) s.allOf.forEach((a) => v(root, a, x, p, errs));
  if (has(s, 'oneOf')) {
    const n = s.oneOf.filter((o) => { const e = []; v(root, o, x, p, e); return e.length === 0; }).length;
    if (n !== 1) errs.push(p + ': oneOf matched ' + n);
  }
  if (has(s, 'if')) { const e = []; v(root, s.if, x, p, e); if (e.length === 0 && has(s, 'then')) v(root, s.then, x, p, errs); }
}
export function validate(schema, x) { lint(schema); const errs = []; v(schema, schema, x, '$', errs); return errs; }
/** Count the oneOf branches a value matches (T-SC-03). */
export function oneOfMatches(schema, defName, x) {
  const s = schema.$defs[defName];
  const list = s.oneOf || (s.$ref ? schema.$defs[s.$ref.replace('#/$defs/', '')].oneOf : null);
  return list.filter((o) => { const e = []; v(schema, o, x, '$', e); return e.length === 0; }).length;
}

/** Schemas ship in <root>/schemas (built pack) or <root>/design/schemas (candidate tree). */
export function schemaDir() {
  for (const d of [path.join(TOOL_ROOT, 'schemas'), path.join(TOOL_ROOT, 'design', 'schemas')]) if (fs.existsSync(path.join(d, 'plan.schema.json'))) return d;
  throw new Error('schemas not found under ' + TOOL_ROOT);
}
let cache = null;
export function loadSchemas() {
  if (cache) return cache;
  const dir = schemaDir(), out = {};
  for (const f of fs.readdirSync(dir).filter((f) => f.endsWith('.schema.json')).sort()) {
    const s = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    lint(s);
    out[f.replace('.schema.json', '')] = s;
  }
  cache = out;
  return out;
}
export const check = (name, doc) => validate(loadSchemas()[name], doc);
