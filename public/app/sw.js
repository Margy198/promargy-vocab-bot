// Service worker мини-приложения: офлайн-режим в обычном браузере.
// Страница и шрифты кладутся в кэш; без интернета приложение открывается из кэша,
// а данные (темы, задания) берет из localStorage — их кэширует само приложение.
const V = "promargy-app-v1";

self.addEventListener("install", (e) => {
  e.waitUntil(
    caches.open(V).then((c) => c.addAll(["./", "./index.html"]).catch(() => {})).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== V).map((k) => caches.delete(k)))).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return; // API — POST, его не трогаем
  const url = new URL(req.url);
  const isShell = req.mode === "navigate" || (url.origin === self.location.origin && /\/app\/(index\.html)?$/.test(url.pathname));
  if (isShell) {
    // Сначала сеть (чтобы обновления доезжали), без сети — копия из кэша
    e.respondWith((async () => {
      const c = await caches.open(V);
      try {
        const r = await fetch(req);
        if (r && r.ok) c.put("./index.html", r.clone());
        return r;
      } catch (err) {
        return (await c.match("./index.html")) || (await c.match("./")) || Response.error();
      }
    })());
    return;
  }
  // Шрифты, telegram-web-app.js и прочие GET: из кэша сразу, в фоне обновляем
  e.respondWith((async () => {
    const c = await caches.open(V);
    const hit = await c.match(req);
    const net = fetch(req).then((r) => { if (r && (r.ok || r.type === "opaque")) c.put(req, r.clone()); return r; }).catch(() => null);
    return hit || (await net) || Response.error();
  })());
});
