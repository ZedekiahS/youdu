/* global PRECACHE, CACHE_VERSION */
// Service worker for the installed app (only registered over https).
// The build prepends PRECACHE (app shell files) and CACHE_VERSION.
// Personal records never pass through here: they live in localStorage and
// IndexedDB. Only public app files and public food data are cached.
const SHELL = "youdu-shell-" + CACHE_VERSION,
  DATA = "youdu-data-v1";
const privateFile =
  /(?:\.backup(?: \(\d+\))?\.json|youdu-raw-storage-[^/]*\.json|\.crdownload|\.part)$/i;

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(SHELL)
      .then((cache) => cache.addAll(PRECACHE))
      .then(() => self.skipWaiting()),
  );
});
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith("youdu-shell-") && k !== SHELL)
            .map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});
async function fromCacheFirst(request, name) {
  const hit = await caches.match(request, { ignoreVary: true });
  if (hit) return hit;
  const response = await fetch(request);
  if (response.ok) (await caches.open(name)).put(request, response.clone());
  return response;
}
async function staleWhileRevalidate(request) {
  const cache = await caches.open(DATA),
    hit = await cache.match(request, { ignoreVary: true });
  const fresh = fetch(request)
    .then((response) => {
      if (response.ok) cache.put(request, response.clone());
      return response;
    })
    .catch(() => hit);
  return hit || fresh;
}
// The newest complete food library stored by src/offline-library.js, if any.
async function libraryFile(request) {
  const names = (await caches.keys()).filter((k) => k.startsWith("youdu-library-"));
  for (const name of names.reverse()) {
    const cache = await caches.open(name);
    if (await cache.match("/data/.complete")) return cache.match(request, { ignoreVary: true });
  }
}
self.addEventListener("fetch", (event) => {
  const request = event.request,
    url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/__youdu") || privateFile.test(url.pathname)) return;
  if (request.mode === "navigate") {
    // Newest page when the computer is reachable, the cached app otherwise.
    event.respondWith(
      fetch(request).catch(() =>
        caches.match("/index.html", { ignoreVary: true }).then((r) => r || Response.error()),
      ),
    );
    return;
  }
  if (url.pathname.startsWith("/assets/") || url.pathname.startsWith("/icons/")) {
    event.respondWith(fromCacheFirst(request, SHELL));
    return;
  }
  // Videos use range requests; leave them to the network.
  if (/\.(?:mp4|webm|glb)$/i.test(url.pathname) || request.headers.has("range")) return;
  // The background library download (src/offline-library.js) needs the server's copy.
  if (request.cache === "reload") return;
  if (url.pathname.startsWith("/data/")) {
    event.respondWith(libraryFile(request).then((hit) => hit || staleWhileRevalidate(request)));
    return;
  }
  if (/^\/(?:images|motion|licenses)\//.test(url.pathname))
    event.respondWith(staleWhileRevalidate(request));
});
