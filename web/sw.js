const name = "ghi-am-hop-v11";
const files = [
  "./",
  "index.html",
  "app.mjs",
  "core.mjs",
  "model.mjs",
  "store.mjs",
  "api.mjs",
  "import.mjs",
  "duration.mjs",
  "compress.mjs",
  "mediabunny.min.mjs",
  "engine.mjs",
  "native.mjs",
  "pcm.js",
  "demo.mjs",
  "style.css",
  "favicon.svg",
  "apple-touch-icon.png",
  "icon-192.png",
  "icon-512.png",
  "maskable-512.png",
  "manifest.webmanifest",
];
self.oninstall = (e) =>
  e.waitUntil(caches.open(name).then((c) => c.addAll(files)));
self.onactivate = (e) =>
  e.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith("ghi-am-hop-") && k !== name)
            .map((k) => caches.delete(k)),
        ),
      ),
  );
self.onfetch = (e) => {
  const u = new URL(e.request.url);
  u.search = "";
  if (
    e.request.method !== "GET" ||
    !files.some((f) => new URL(f, self.registration.scope).href === u.href)
  )
    return;
  e.respondWith(
    fetch(e.request).catch(() =>
      caches.open(name).then((c) => c.match(u.href)),
    ),
  );
};
