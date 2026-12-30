/* The public door. vault.json holds the GitHub key, locked with the name and password. The app and the progress come from a private repository:
   without the password there is nothing to see here. Progress: state.json on the branch `live`, merged, never overwritten. */
(() => {
  const API = 'https://api.github.com/repos/MaedehMosayebi/fluent-german', REAL = window.fetch.bind(window), q = (s) => document.querySelector(s), enc = new TextEncoder();
  const un64 = (s) => Uint8Array.from(atob(s.replace(/\s/g, '')), (c) => c.charCodeAt(0)), to64 = (b) => { let s = ''; for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode(...b.subarray(i, i + 32768)); return btoa(s); };
  const msg = (t) => { const m = q('#lgMsg'); if (m) m.textContent = t; };
  let KEY = null, LOCK = null; // LOCK = what name and password open, only until it was used

  /* small store on this device: the last progress, also without internet */
  const db = new Promise((ok, no) => { const r = indexedDB.open('fluent-german', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
  const kv = async (mode, f) => { const d = await db; return new Promise((ok, no) => { const r = f(d.transaction('kv', mode).objectStore('kv')); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); }); };
  const get = (k) => kv('readonly', (s) => s.get(k)), put = (k, v) => kv('readwrite', (s) => s.put(v, k));

  const gh = (path, o = {}) => REAL(API + path, { cache: 'no-store', signal: AbortSignal.timeout(20000), ...o, headers: { Authorization: 'Bearer ' + KEY, Accept: 'application/vnd.github+json', ...(o.headers || {}) } });
  class Refused extends Error {}

  async function unlock(name, pass) {
    const v = await (await REAL('vault.json', { cache: 'no-store' })).json(), id = name.trim().toLowerCase();
    const base = await crypto.subtle.importKey('raw', enc.encode(pass.normalize('NFC')), 'PBKDF2', false, ['deriveKey']);
    const k = await crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: un64(v.salt), iterations: v.n }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    const text = new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: un64(v.iv), additionalData: enc.encode(id) }, k, un64(v.box)));
    LOCK = (iv) => [{ name: 'AES-GCM', iv, additionalData: enc.encode(id + '|talk') }, k]; return text;
  }

  /* ---------- talking: Groq, free, with the learner's own key. talk.json on the branch `live` holds it, locked with the same name and password ---------- */
  const GROQ = 'https://api.groq.com/openai/v1', MODELS = ['openai/gpt-oss-120b', 'qwen/qwen3.8-27b', 'openai/gpt-oss-20b'], REST = {};
  let TALK = null;
  const oops = (code) => Object.assign(new Error(code), { code }), store = () => (localStorage.fgKey ? localStorage : sessionStorage);
  async function talkFile() { const r = await gh('/contents/talk.json?ref=live'); if (r.status === 404) return null; if (!r.ok) throw new Error('GitHub ' + r.status); const j = await r.json(); return { sha: j.sha, v: JSON.parse(new TextDecoder().decode(un64(j.content))) }; }
  async function talkOpen() {
    const l = LOCK; LOCK = null;
    const f = await talkFile(); if (!f) return;
    try { TALK = new TextDecoder().decode(await crypto.subtle.decrypt(...l(un64(f.v.iv)), un64(f.v.box))); } catch (e) { throw oops('lock'); }
    store().fgTalk = TALK;
  }
  const right = async (name, pass) => { try { await unlock(name, pass); } catch (e) { throw e.name === 'OperationError' ? oops('pass') : e; } };
  window.fgTalk = {
    on: () => !!TALK, saved: async () => !!await talkFile(),
    open: async (name, pass) => { await right(name, pass); await talkOpen(); },
    async add(name, pass, key) {
      await right(name, pass); const l = LOCK; LOCK = null;
      const t = /^[\x21-\x7e]+$/.test(key) ? await REAL(GROQ + '/models', { headers: { Authorization: 'Bearer ' + key }, signal: AbortSignal.timeout(20000) }) : { status: 401 }; if (t.status === 401 || t.status === 403) throw oops('key'); if (!t.ok) throw new Error('Groq ' + t.status);
      const iv = crypto.getRandomValues(new Uint8Array(12)), v = { iv: to64(iv), box: to64(new Uint8Array(await crypto.subtle.encrypt(...l(iv), enc.encode(key)))) };
      const old = await talkFile(), r = await gh('/contents/talk.json', { method: 'PUT', body: JSON.stringify({ message: 'Talking on the website', branch: 'live', ...(old ? { sha: old.sha } : {}), content: to64(enc.encode(JSON.stringify(v))) }) });
      if (!r.ok) throw new Error('GitHub ' + r.status); TALK = key; store().fgTalk = key;
    },
    async remove() {
      const f = await talkFile(); if (f) { const r = await gh('/contents/talk.json', { method: 'DELETE', body: JSON.stringify({ message: 'Talking off', branch: 'live', sha: f.sha }) }); if (!r.ok) throw new Error('GitHub ' + r.status); }
      TALK = null; delete sessionStorage.fgTalk; delete localStorage.fgTalk;
    },
  };
  /* One answer. Each model has its own free part: the next one steps in when one is used up. */
  async function ask({ system, messages, model }) {
    if (model === 'opus') throw new Error('This works on your laptop.'); // the level test needs the stronger teacher
    if (!TALK) throw oops('off');
    const list = [{ role: 'system', content: system + '\nWrite only your reply.' }, ...messages.slice(-24).map((m) => ({ role: m.role === 'learner' ? 'user' : 'assistant', content: m.content }))], json = /JSON only/.test(system);
    for (let round = 0; ; round++) {
      let wait = Infinity, used = 0, last = 0;
      for (const m of MODELS) {
        if (REST[m] > Date.now()) { used++; wait = Math.min(wait, REST[m] - Date.now()); continue; }
        const r = await REAL(GROQ + '/chat/completions', { method: 'POST', signal: AbortSignal.timeout(40000), headers: { Authorization: 'Bearer ' + TALK, 'Content-Type': 'application/json' },
          body: JSON.stringify({ model: m, messages: list, max_completion_tokens: json ? 1800 : 900, temperature: json ? .2 : .7, ...(m.startsWith('openai/') ? { reasoning_effort: 'low' } : { reasoning_format: 'hidden' }) }) });
        if (r.status === 401) throw oops('key');
        const j = await r.json().catch(() => ({}));
        if (r.ok) { const t = String(j.choices?.[0]?.message?.content || '').replace(/<think>[\s\S]*?<\/think>/g, '').trim(); if (t) return t; last = 'empty'; continue; }
        last = r.status; if (r.status !== 429) continue;
        const s = /try again in (?:(\d+)h)?(?:(\d+)m(?!s))?(?:([\d.]+)s)?(?:([\d.]+)ms)?/i.exec(j.error?.message || '') || [], ms = ((+s[1] || 0) * 3600 + (+s[2] || 0) * 60 + (+s[3] || 0)) * 1000 + (+s[4] || 0) || 60000;
        REST[m] = Date.now() + ms + 300; used++; wait = Math.min(wait, ms + 300);
      }
      if (!used || last === 'empty') throw new Error('Groq ' + last);
      if (round > 1 || wait > 25000) throw oops('full');
      await new Promise((ok) => setTimeout(ok, wait));
    }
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
    if (name === 'claude') { try { return reply({ text: await ask(JSON.parse(o.body)) }); } catch (e) { return reply({ error: e.message, code: ['off', 'key', 'full'].includes(e.code) ? e.code : undefined }); } }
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
    msg('Opening your dashboard…'); await worker(); P = await get('progress') || null;
    try {
      const r = await gh('/git/trees/main?recursive=1'); if (r.status === 401 || r.status === 404) throw new Refused(); if (!r.ok) throw new Error('GitHub ' + r.status);
      const files = {}; (await r.json()).tree.forEach((x) => { if (x.type === 'blob' && (x.path.startsWith('app/') || x.path === 'data/course.json')) files[x.path] = x.sha; });
      await tell(files); await pull();
    } catch (e) { if (e instanceof Refused || !P) throw e; } // no internet: go on with what is on this device
    TALK = store().fgTalk || null; if (!TALK && LOCK) await talkOpen().catch(() => {});
    window.WEB = true; // '/index.html' (outside this folder) is the private page, see sw.js
    const doc = new DOMParser().parseFromString(await (await REAL('/index.html', { cache: 'no-store' }).then((r) => { if (!r.ok) throw new Error('app ' + r.status); return r; })).text(), 'text/html');
    const css = [...doc.querySelectorAll('link[rel=stylesheet]')].map((l) => new Promise((ok) => { const n = document.createElement('link'); n.rel = 'stylesheet'; n.href = l.getAttribute('href'); n.onload = n.onerror = ok; document.head.append(n); }));
    await Promise.all(css); const js = [...doc.querySelectorAll('script[src]')].map((s) => s.getAttribute('src')); doc.querySelectorAll('script').forEach((s) => s.remove());
    document.documentElement.lang = 'de'; document.body.innerHTML = doc.body.innerHTML; q('link[href="login.css"]').remove();
    const out = document.createElement('button'); out.textContent = 'Log out'; out.onclick = logout; const tk = document.createElement('button'); tk.textContent = 'Talking'; tk.onclick = () => { location.hash = 'talk'; }; q('nav .more div').append(tk, out);
    js.forEach((src) => { const n = document.createElement('script'); n.src = src; n.async = false; document.body.append(n); });
    if (P && !same(P.cur, P.base)) later(2000);
    document.addEventListener('visibilitychange', () => { if (document.hidden) { if (!same(P.cur, P.base)) later(0); } else queue(pull).catch(() => {}); });
    window.addEventListener('online', () => later(1000));
  }
  async function logout() {
    try { await queue(push); } catch (e) { if (!confirm('The newest progress is not saved online yet. Log out anyway?')) return; }
    delete sessionStorage.fgKey; delete localStorage.fgKey; delete sessionStorage.fgTalk; delete localStorage.fgTalk; await kv('readwrite', (s) => s.clear()); await caches.delete('fg-files'); location.href = location.pathname;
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
