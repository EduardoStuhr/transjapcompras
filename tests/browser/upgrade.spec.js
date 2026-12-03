import { test, expect } from "@playwright/test";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";

test("PWA instalada troca o cache antigo e carrega a nova versão offline", async ({ page }) => {
  const root = new URL("../../dist/", import.meta.url);
  let old = true;
  const server = createServer(async (req, res) => {
    const path = new URL(req.url, "http://localhost").pathname;
    res.setHeader("cache-control", "no-store");
    if (path === "/sw.js" && old) {
      res.setHeader("content-type", "text/javascript");
      res.end(`self.addEventListener('install',e=>e.waitUntil(caches.open('transjap-shell-old').then(c=>c.add('/'))));self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));`);
      return;
    }
    try {
      const file = path === "/" ? "index.html" : path.slice(1);
      const types = {html:"text/html",js:"text/javascript",css:"text/css",png:"image/png",webp:"image/webp",webmanifest:"application/manifest+json"};
      res.setHeader("content-type", types[file.split(".").pop()] || "application/octet-stream");
      res.end(await readFile(new URL(file,root)));
    } catch { res.writeHead(404).end(); }
  });
  await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
  try {
    await page.goto("http://127.0.0.1:"+server.address().port);
    await page.evaluate(()=>navigator.serviceWorker.ready);
    await expect.poll(()=>page.evaluate(()=>caches.keys())).toContain("transjap-shell-old");
    old=false;
    await page.evaluate(async()=>{ await (await navigator.serviceWorker.ready).update(); });
    await expect.poll(()=>page.evaluate(()=>caches.keys())).not.toContain("transjap-shell-old");
    await page.context().setOffline(true);
    await page.reload();
    await expect(page.getByRole("heading",{name:"Entrar"})).toBeVisible();
  } finally { server.closeAllConnections(); await new Promise(resolve=>server.close(resolve)); }
});
