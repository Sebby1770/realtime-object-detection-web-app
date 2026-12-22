// The installer alone writes caches. Ignore all writes, API routes, blobs,
// arbitrary cross-origin requests and files outside this deployment's scope.
const scope = self.registration.scope;
const prefix = "realtime-detection:" + scope;
const pointer = new URL(".offline-active", scope).href;
const media = "https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite0/";
const embedder = "https://storage.googleapis.com/mediapipe-models/image_embedder/mobilenet_v3_small/float32/1/mobilenet_v3_small.tflite";
const runtime = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@";

self.addEventListener("install", (event) => event.waitUntil(self.skipWaiting()));
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

async function cached(url) {
  const entry = await caches.match(pointer, { cacheName: prefix });
  if (!entry) return undefined;
  const { cache } = await entry.json();
  if (!cache?.startsWith(prefix + ":")) return undefined;
  return caches.match(url, { cacheName: cache, ignoreVary: true });
}

async function partial(response, range) {
  // Video seeking needs a 206 response even on a disconnected cold start.
  const match = /^bytes=(\d+)-(\d*)$/.exec(range);
  if (!match) return response;
  const body = await response.blob();
  const start = Number(match[1]);
  const end = match[2] ? Math.min(Number(match[2]), body.size - 1) : body.size - 1;
  if (start > end) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${body.size}` } });
  return new Response(body.slice(start, end + 1, body.type), {
    status: 206,
    headers: {
      "Content-Type": body.type,
      "Content-Length": String(end - start + 1),
      "Content-Range": `bytes ${start}-${end}/${body.size}`,
      "Accept-Ranges": "bytes",
    },
  });
}

async function local(request, key) {
  // Online reloads pick up the newest shell and offer a pack upgrade.
  try {
    if (!self.navigator.onLine) throw new Error("Offline");
    return await fetch(request);
  } catch (error) {
    const hit = await cached(key);
    if (!hit) throw error;
    const range = request.headers.get("range");
    return range ? partial(hit, range) : hit;
  }
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET") return;
  if (url.href === embedder || url.href.startsWith(runtime) || url.href.startsWith(media)) {
    if (request.cache === "reload") return;
    event.respondWith(cached(url.href).then((hit) => hit || fetch(request)));
    return;
  }
  if (!url.href.startsWith(scope)) return;
  const path = url.pathname.slice(new URL(scope).pathname.length);
  if (path === "health") {
    if (!self.navigator.onLine) event.respondWith(new Response(null, { status: 204 }));
    else event.respondWith(fetch(request).catch(() => new Response(null, { status: 204 })));
  } else if (["", "index.html", "favicon.svg"].includes(path) || path.startsWith("static/")) {
    event.respondWith(local(request, new URL(path === "index.html" ? "." : path, scope).href));
  }
});
