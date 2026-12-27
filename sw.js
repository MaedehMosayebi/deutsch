/* Serves the private app files to a logged-in page. The key stays in the page: this worker asks for it when it needs a file. */
const API = 'https://api.github.com/repos/MaedehMosayebi/fluent-german', ROOT = new URL(self.registration.scope).pathname, STORE = 'fg-files';
const OPEN = ['', 'index.html', 'login.js', 'login.css', 'login-merge.js', 'sw.js', 'vault.json'];
const TYPES = { js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', json: 'application/json', html: 'text/html; charset=utf-8', txt: 'text/plain; charset=utf-8', jpg: 'image/jpeg', png: 'image/png', svg: 'image/svg+xml', mp3: 'audio/mpeg' };
let FILES = null;
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('message', (e) => {
  if (e.data.files) e.waitUntil((async () => {
    FILES = e.data.files; const c = await caches.open(STORE), keep = new Set(Object.values(FILES).map((s) => new URL(ROOT + '_blob/' + s, location).href)); keep.add(new URL(ROOT + '_files', location).href);
    await c.put(ROOT + '_files', new Response(JSON.stringify(FILES)));
    for (const q of await c.keys()) if (!keep.has(q.url)) await c.delete(q);
    e.ports[0].postMessage('ok');
  })());
});
const files = async () => FILES || (FILES = await (await caches.open(STORE)).match(ROOT + '_files').then((r) => (r ? r.json() : {})));
async function key(id) {
  const c = await self.clients.get(id); if (!c) return null;
  return new Promise((res) => { const m = new MessageChannel(); m.port1.onmessage = (e) => res(e.data); setTimeout(() => res(null), 5000); c.postMessage('key', [m.port2]); });
}
async function serve(req, path, id) {
  const sha = (await files())[path]; if (!sha) return new Response('not found', { status: 404 });
  const c = await caches.open(STORE), at = ROOT + '_blob/' + sha; let hit = await c.match(at);
  if (!hit) {
    const k = await key(id); if (!k) return new Response('not logged in', { status: 401 });
    const r = await fetch(`${API}/git/blobs/${sha}`, { headers: { Authorization: 'Bearer ' + k, Accept: 'application/vnd.github.raw+json' } });
    if (!r.ok) return new Response('not loaded', { status: 502 });
    hit = new Response(await r.arrayBuffer(), { headers: { 'Content-Type': TYPES[path.split('.').pop()] || 'application/octet-stream' } }); await c.put(at, hit.clone());
  }
  const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.get('range') || ''); if (!range) return hit; // phones ask for sound in pieces
  const b = await hit.arrayBuffer(), a = +range[1], z = range[2] ? Math.min(+range[2], b.byteLength - 1) : b.byteLength - 1;
  return new Response(b.slice(a, z + 1), { status: 206, headers: { 'Content-Type': hit.headers.get('Content-Type'), 'Content-Range': `bytes ${a}-${z}/${b.byteLength}`, 'Accept-Ranges': 'bytes', 'Content-Length': String(z - a + 1) } });
}
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url); if (e.request.method !== 'GET' || u.origin !== location.origin || e.request.mode === 'navigate') return;
  const rel = decodeURIComponent(u.pathname.startsWith(ROOT) ? u.pathname.slice(ROOT.length) : u.pathname.slice(1));
  if (u.pathname.startsWith(ROOT) && OPEN.includes(rel)) return;
  e.respondWith(serve(e.request, rel === 'api/course' ? 'data/course.json' : 'app/' + rel, e.clientId));
});
