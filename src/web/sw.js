// Version {{VERSION}}. Fetches the newest LuxFolio when there is internet, and uses the copy kept here when there is not.
// It only ever asks for LuxFolio's own files. PDFs never pass through it.
const KEEP = 'luxfolio-app', FILES = ['./', 'web.js', 'manifest.webmanifest', 'icon.svg', 'icon.png'];
const fresh = (u, o) => fetch(u, { cache: 'no-cache', ...o });
self.addEventListener('install', e => e.waitUntil((async () => {
  const c = await caches.open(KEEP);
  await c.addAll(FILES.map(f => new Request(new URL(f, self.registration.scope).href, { cache: 'no-cache' })));   // all of them, or none
  await self.skipWaiting();
})()));
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url); u.search = ''; u.hash = '';
  const key = u.href.replace(/index\.html$/, '');
  if (e.request.method !== 'GET' || !FILES.some(f => new URL(f, self.registration.scope).href === key)) return;
  e.respondWith((async () => {
    const c = await caches.open(KEEP), kept = await c.match(key);
    const get = fresh(key).then(async r => { if (r.ok) await c.put(key, r.clone()); return r; });
    if (!kept) return get;
    e.waitUntil(get.catch(() => {}));
    // no answer within 4 seconds, or a fault at the other end: open the copy kept here
    const r = await Promise.race([get.catch(() => null), new Promise(ok => setTimeout(ok, 4000))]);
    return r && r.ok ? r : kept;
  })());
});
