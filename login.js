/* The public door. vault.json holds the GitHub key, locked with the name and password. The app and the progress come from a private repository:
   without the password there is nothing to see here. Progress: state.json on the branch `live`, merged, never overwritten. */
(() => {
  const API = 'https://api.github.com/repos/MaedehMosayebi/fluent-german', REAL = window.fetch.bind(window), q = (s) => document.querySelector(s), enc = new TextEncoder();
  const un64 = (s) => Uint8Array.from(atob(s.replace(/\s/g, '')), (c) => c.charCodeAt(0)), to64 = (b) => { let s = ''; for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode(...b.subarray(i, i + 32768)); return btoa(s); };
  const msg = (t) => { const m = q('#lgMsg'); if (m) m.textContent = t; };
  let KEY = null;

  /* small store on this device: the last progress, also without internet */
  const db = new Promise((ok, no) => { const r = indexedDB.open('fluent-german', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
  const kv = async (mode, f) => { const d = await db; return new Promise((ok, no) => { const r = f(d.transaction('kv', mode).objectStore('kv')); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); }); };
  const get = (k) => kv('readonly', (s) => s.get(k)), put = (k, v) => kv('readwrite', (s) => s.put(v, k));

  const gh = (path, o = {}) => REAL(API + path, { cache: 'no-store', signal: AbortSignal.timeout(20000), ...o, headers: { Authorization: 'Bearer ' + KEY, Accept: 'application/vnd.github+json', ...(o.headers || {}) } });
  class Refused extends Error {}

  async function unlock(name, pass) {
    const v = await (await REAL('vault.json', { cache: 'no-store' })).json(), id = name.trim().toLowerCase();
    const base = await crypto.subtle.importKey('raw', enc.encode(pass.normalize('NFC')), 'PBKDF2', false, ['deriveKey']);
    const k = await crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: un64(v.salt), iterations: v.n }, base, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
    return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: un64(v.iv), additionalData: enc.encode(id) }, k, un64(v.box)));
  }

  /* ---------- progress ---------- */
  let P = null, busy = Promise.resolve(), timer = null, since = 0; // P = { base, cur, sha, sent }
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const queue = (f) => (busy = busy.then(f, f));
  async function remote() {
    const r = await gh('/contents/state.json?ref=live'); if (r.status === 401) throw new Refused(); if (!r.ok) throw new Error('GitHub ' + r.status);
    const j = await r.json(); return { sha: j.sha, state: JSON.parse(new TextDecoder().decode(un64(j.content))) };
  }
  async function pull() {
    const r = await remote();
    if (!P) P = { base: r.state, cur: r.state, sha: r.sha };
    else if (r.sha !== P.sha) {
      const base = P.sent && same(P.sent, r.state) ? P.sent : P.base; // our own save, whose answer got lost
      P = { cur: mergeState(base, P.cur, r.state), base: r.state, sha: r.sha };
    }
    await put('progress', P);
  }
  async function push() {
    for (let i = 0; i < 4 && !same(P.cur, P.base); i++) {
      const mine = P.cur; P.sent = mine; await put('progress', P);
      const r = await gh('/contents/state.json', { method: 'PUT', body: JSON.stringify({ message: 'Progress from the website', branch: 'live', sha: P.sha, content: to64(enc.encode(JSON.stringify(mine, null, 1))) }) });
      if (r.ok) { P.sha = (await r.json()).content.sha; P.base = mine; delete P.sent; await put('progress', P); continue; }
      if (r.status !== 409 && r.status !== 422) throw new Error('GitHub ' + r.status);
      await pull();
    }
    since = 0;
  }
  const later = (ms) => { clearTimeout(timer); timer = setTimeout(() => queue(push).catch(() => later(30000)), ms); };
  const reply = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json' } });
  async function api(name, o) {
    if (name === 'status') return reply({ claude: false, azure: false, mia: false });
    if (name !== 'state') return reply({ error: 'This works on your laptop.' }, 503);
    if (!o || o.method !== 'POST') return reply(P.cur);
    P.cur = JSON.parse(o.body); await put('progress', P); // safe on this device first
    since = since || Date.now(); later(Math.max(0, Math.min(15000, since + 60000 - Date.now()))); return reply({ ok: true });
  }
  window.fetch = (u, o) => { const m = typeof u === 'string' && /^\/api\/(state|status|claude|tts|assess)\b/.exec(u); return m ? api(m[1], o) : REAL(u, o); };

  /* ---------- start ---------- */
  async function worker() {
    try { await navigator.serviceWorker.register('sw.js'); } catch (e) { console.error(e); throw new Error('worker'); } await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) await Promise.race([new Promise((ok) => navigator.serviceWorker.addEventListener('controllerchange', ok, { once: true })), new Promise((ok) => setTimeout(ok, 3000))]);
    if (!navigator.serviceWorker.controller) { if (sessionStorage.fgAgain) throw new Error('worker'); sessionStorage.fgAgain = 1; location.reload(); return new Promise(() => {}); }
    delete sessionStorage.fgAgain; navigator.serviceWorker.addEventListener('message', (e) => { if (e.data === 'key') e.ports[0].postMessage(KEY); }); navigator.serviceWorker.startMessages();
  }
  const tell = (files) => new Promise((ok) => { const m = new MessageChannel(); m.port1.onmessage = ok; navigator.serviceWorker.controller.postMessage({ files }, [m.port2]); });
  async function open() {
    msg('Opening your classroom…'); await worker(); P = await get('progress') || null;
    try {
      const r = await gh('/git/trees/main?recursive=1'); if (r.status === 401 || r.status === 404) throw new Refused(); if (!r.ok) throw new Error('GitHub ' + r.status);
      const files = {}; (await r.json()).tree.forEach((x) => { if (x.type === 'blob' && (x.path.startsWith('app/') || x.path === 'data/course.json')) files[x.path] = x.sha; });
      await tell(files); await pull();
    } catch (e) { if (e instanceof Refused || !P) throw e; } // no internet: go on with what is on this device
    window.WEB = true; // '/index.html' (outside this folder) is the private page, see sw.js
    const doc = new DOMParser().parseFromString(await (await REAL('/index.html', { cache: 'no-store' }).then((r) => { if (!r.ok) throw new Error('app ' + r.status); return r; })).text(), 'text/html');
    const css = [...doc.querySelectorAll('link[rel=stylesheet]')].map((l) => new Promise((ok) => { const n = document.createElement('link'); n.rel = 'stylesheet'; n.href = l.getAttribute('href'); n.onload = n.onerror = ok; document.head.append(n); }));
    await Promise.all(css); const js = [...doc.querySelectorAll('script[src]')].map((s) => s.getAttribute('src')); doc.querySelectorAll('script').forEach((s) => s.remove());
    document.documentElement.lang = 'de'; document.body.innerHTML = doc.body.innerHTML; q('link[href="login.css"]').remove();
    const out = document.createElement('button'); out.textContent = 'Log out'; out.onclick = logout; q('nav .more div').append(out);
    js.forEach((src) => { const n = document.createElement('script'); n.src = src; n.async = false; document.body.append(n); });
    if (P && !same(P.cur, P.base)) later(2000);
    document.addEventListener('visibilitychange', () => { if (document.hidden) { if (!same(P.cur, P.base)) later(0); } else queue(pull).catch(() => {}); });
    window.addEventListener('online', () => later(1000));
  }
  async function logout() {
    try { await queue(push); } catch (e) { if (!confirm('The newest progress is not saved online yet. Log out anyway?')) return; }
    delete sessionStorage.fgKey; delete localStorage.fgKey; await kv('readwrite', (s) => s.clear()); await caches.delete('fg-files'); location.href = location.pathname;
  }
  const form = (t = '') => { q('#lgForm').hidden = false; msg(t); q('#lgName').focus(); };
  const fail = (e) => { KEY = null; if (e instanceof Refused) { delete sessionStorage.fgKey; delete localStorage.fgKey; } form(e instanceof Refused ? 'Your GitHub key does not work any more. Make a new one on your laptop.' : e.message === 'worker' ? 'This browser can’t open it. Please use Chrome or Safari, not a private window.' : 'It did not open. Check your internet and try again.'); console.error(e); };
  q('#lgForm').onsubmit = async (e) => {
    e.preventDefault(); const b = q('#lgGo'); b.disabled = true; msg('One moment…');
    try { KEY = await unlock(q('#lgName').value, q('#lgPass').value); } catch (x) { b.disabled = false; msg(x.name === 'OperationError' ? 'Name or password is not right. Try again.' : 'The login is not ready yet, or there is no internet.'); return; }
    (q('#lgKeep').checked ? localStorage : sessionStorage).fgKey = KEY;
    try { await open(); } catch (x) { b.disabled = false; fail(x); }
  };
  KEY = sessionStorage.fgKey || localStorage.fgKey || null;
  if (KEY) open().catch(fail); else form();
})();
