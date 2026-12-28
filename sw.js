// PocketScope : fonctionne aussi hors ligne (l'appli elle-même ; les données radio viennent du module).
const VERSION = "pocketscope-1.2.2";
const SHELL = ["./", "index.html", "css/style.css", "js/app.js", "js/companion.js", "js/ble.js", "js/bbs.js", "js/sky.js", "js/route.js", "js/finder.js", "js/names.js",
  "vendor/satellite.esm.js", "vendor/leaflet/leaflet.js", "vendor/leaflet/leaflet.css", "manifest.webmanifest",
  "icons/icon-192.png", "icons/icon-512.png"];
self.addEventListener("install", e => { e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: "reload" })))).then(() => self.skipWaiting())); });
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== VERSION && k !== "osm-tiles").map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", e => {
  const u = new URL(e.request.url);
  if (u.hostname === "tile.openstreetmap.org") {           // tuiles : réseau d'abord, copie gardée pour le hors-ligne
    e.respondWith(caches.open("osm-tiles").then(async c => {
      try { const r = await fetch(e.request); if (r.ok) c.put(e.request, r.clone()); return r; }
      catch (err) { const m = await c.match(e.request); if (m) return m; throw err; }
    }));
    return;
  }
  if (u.origin !== location.origin) return;               // satellites et soleil : toujours en direct
  e.respondWith(caches.match(e.request).then(m => m || fetch(e.request)));
});
