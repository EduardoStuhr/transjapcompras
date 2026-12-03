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
self.addEventListener('install', event => event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(urls))));
self.addEventListener('activate', event => event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('transjap-shell-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== location.origin || url.search || !urls.includes(url.pathname)) return;
  event.respondWith(caches.open(CACHE).then(async cache => await cache.match(url.pathname, {ignoreVary:true}) || fetch(event.request)));
});`,
        });
      },
    },
  ],
});
