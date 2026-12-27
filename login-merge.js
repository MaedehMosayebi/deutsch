/* Two devices, one progress. mergeState(base, a, b): base = what both started from. Nothing that was added on either side gets lost.
   Same rules in mac/sync.py (tested against each other). Minutes are added up; lists are matched by sentence or by content. */
function mergeState(base, a, b) {
  const NO = undefined, isL = Array.isArray, isD = (x) => x !== null && typeof x === 'object' && !isL(x), S = (x) => (x === NO ? '' : canon(x));
  function canon(x) { return isL(x) ? '[' + x.map(canon).join(',') + ']' : isD(x) ? '{' + Object.keys(x).sort().map((k) => JSON.stringify(k) + ':' + canon(x[k])).join(',') + '}' : JSON.stringify(x); }
  const keyed = (l) => { const m = new Map(), n = {}; (isL(l) ? l : []).forEach((x) => { const k = isD(x) && typeof x.de === 'string' ? 'de:' + x.de : S(x); n[k] = (n[k] || 0) + 1; m.set(k + '#' + n[k], x); }); return m; };
  const go = (o, x, y, path) => {
    if (S(x) === S(y) || S(y) === S(o)) return x;
    if (S(x) === S(o)) return y;
    if (x === NO) return y; if (y === NO) return x; // changed on one side, deleted on the other: keep it
    if (isD(x) && isD(y)) { const r = {}, ob = isD(o) ? o : {}; new Set([...Object.keys(x), ...Object.keys(y)]).forEach((k) => { const v = go(ob[k], x[k], y[k], path ? path + '.' + k : k); if (v !== NO) r[k] = v; }); return r; }
    if (isL(x) && isL(y)) { const mo = keyed(o), mx = keyed(x), my = keyed(y), r = []; [...mx.keys(), ...[...my.keys()].filter((k) => !mx.has(k))].forEach((k) => { const v = go(mo.get(k), mx.get(k), my.get(k), path + '[]'); if (v !== NO) r.push(v); }); return r; }
    if (typeof x === 'number' && typeof y === 'number') return path.startsWith('log.') ? x + y - (typeof o === 'number' ? o : 0) : Math.max(x, y);
    if (typeof x === 'string' && typeof y === 'string') return x > y ? x : y;
    if (x === null) return y;
    return y === null ? x : x;
  };
  return go(base, a, b, '');
}
/* put `src` into `dst` without replacing objects the page is holding right now */
function mergeInto(dst, src) {
  const obj = (x) => x !== null && typeof x === 'object';
  if (Array.isArray(dst)) {
    const key = (x) => (obj(x) && typeof x.de === 'string' ? 'de:' + x.de : JSON.stringify(x)), old = new Map(); dst.forEach((x) => obj(x) && old.set(key(x), x));
    const l = src.map((x) => { const o = obj(x) && old.get(key(x)); if (!o) return x; old.delete(key(x)); return mergeInto(o, x); }); dst.splice(0, dst.length, ...l); return dst;
  }
  Object.keys(dst).forEach((k) => { if (!(k in src)) delete dst[k]; });
  Object.keys(src).forEach((k) => { if (obj(src[k]) && obj(dst[k]) && Array.isArray(src[k]) === Array.isArray(dst[k])) mergeInto(dst[k], src[k]); else dst[k] = src[k]; });
  return dst;
}
