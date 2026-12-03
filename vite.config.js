import { defineConfig } from "vite";
import { createHash } from "node:crypto";

export default defineConfig({
  plugins: [
    {
      name: "offline-app-shell",
      generateBundle(_, bundle) {
        const urls = [
          "/",
          "/index.html",
          "/manifest.webmanifest",
          "/icon-32.png",
          "/icon-180.png",
          "/icon-192.png",
          "/icon-512.png",
          ...Object.keys(bundle)
            .filter((k) => k.startsWith("assets/"))
            .map((k) => "/" + k),
        ];
        const key =
          "transjap-shell-" +
          createHash("sha256")
            .update(JSON.stringify(urls))
            .digest("hex")
            .slice(0, 16);
        this.emitFile({
          type: "asset",
          fileName: "sw.js",
          source: `
const CACHE = ${JSON.stringify(key)};
const urls = ${JSON.stringify(urls)};
self.addEventListener('install', event => event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(urls)).then(() => self.skipWaiting())));
self.addEventListener('activate', event => event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('transjap-shell-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== location.origin || url.search || !urls.includes(url.pathname)) return;
  if (event.request.mode === 'navigate') {
    event.respondWith(fetch(event.request, {cache:'no-store'}).catch(() => caches.match('/index.html')));
    return;
  }
  event.respondWith(caches.open(CACHE).then(async cache => await cache.match(url.pathname, {ignoreVary:true}) || fetch(event.request)));
});
self.addEventListener('push', event => {
  if (!event.data) return;
  const n = event.data.json();
  if (!/^[a-f0-9-]{36}$/i.test(n.request)) return;
  event.waitUntil(self.registration.showNotification('Transjap Compras', {
    body: n.message, icon: '/icon-192.png', tag: 'notice-' + n.id,
    data: {request: n.request, notice: n.id}
  }));
});
self.addEventListener('notificationclick', event => {
  event.notification.close();
  const url = new URL('/#request=' + encodeURIComponent(event.notification.data.request) + '&notice=' + encodeURIComponent(event.notification.data.notice), self.location.origin).href;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({type:'window', includeUncontrolled:true});
    const app = windows.find(w => new URL(w.url).origin === self.location.origin);
    if (app) { await app.navigate(url); await app.focus(); }
    else await self.clients.openWindow(url);
  })());
});`,
        });
      },
    },
  ],
});
