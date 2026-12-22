import { h } from "./core/dom.js";
import { LITE0_SHA256, RUNTIME_ASSETS, TASKS_VERSION } from "./offline-assets.js";

const scope = new URL("../", import.meta.url).href;
const prefix = "realtime-detection:" + scope;
const pointer = new URL(".offline-active", scope).href;
const manifest = new URL("static/offline-manifest.json", scope).href;

export async function verifyBytes(data, asset) {
  const hash = await crypto.subtle.digest("SHA-256", data);
  const hex = Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("");
  if (hex !== asset.sha256 || data.byteLength !== asset.bytes) {
    throw new Error(`Integrity check failed for ${asset.url.split("/").pop() || "index.html"}.`);
  }
}

async function activePack() {
  const record = await caches.match(pointer, { cacheName: prefix });
  return record ? record.json() : null;
}

async function cleanPacks(keep) {
  for (const name of await caches.keys()) {
    if (name.startsWith(prefix + ":") && name !== keep) await caches.delete(name);
  }
}

async function removePack() {
  const registration = await navigator.serviceWorker.getRegistration(scope);
  if (registration?.scope === scope && registration.active?.scriptURL === new URL("sw.js", scope).href) {
    await registration.unregister();
  }
  await caches.delete(prefix);
  await cleanPacks();
}

async function getManifest() {
  const response = await fetch(manifest, { cache: "no-store" });
  if (!response.ok) throw new Error("The offline file list is unavailable.");
  const pack = await response.json();
  if (!pack.version || !pack.assets?.length || pack.assets.some(({ url }) => !new URL(url, scope).href.startsWith(scope))) {
    throw new Error("Invalid offline file list.");
  }
  return pack;
}

async function installPack(pack, progress, signal) {
  const old = await activePack();
  await cleanPacks(old?.cache);
  const cache = `${prefix}:${pack.version}:${crypto.randomUUID()}`;
  const stage = await caches.open(cache);
  const assets = [...pack.assets, ...RUNTIME_ASSETS];
  const bytes = assets.reduce((sum, asset) => sum + asset.bytes, 0);
  let loaded = 0;
  try {
    for (const asset of assets) {
      const url = new URL(asset.url, scope).href;
      const response = await fetch(url, { cache: "reload", credentials: "omit", signal });
      if (!response.ok) throw new Error(`Download failed (${response.status}).`);
      // Preserve same-origin security headers on disconnected navigations.
      const shellResponse = url.startsWith(scope) ? response.clone() : null;
      const data = await response.arrayBuffer();
      await verifyBytes(data, asset);
      // Reconstruct a basic response so classic scripts and WASM are usable
      // by both no-cors script injection and ES module imports in workers.
      const headers = { "Content-Type": response.headers.get("Content-Type") };
      await stage.put(url, shellResponse || new Response(data, { headers }));
      loaded += asset.bytes;
      progress(loaded, bytes);
    }
    await stage.put(manifest, Response.json(pack));
    signal.throwIfAborted();
    await navigator.serviceWorker.register(new URL("sw.js", scope), { scope, updateViaCache: "none" });
    const registration = await Promise.race([
      navigator.serviceWorker.ready,
      new Promise((_, reject) => {
        const timer = setTimeout(() => reject(new Error("Offline worker setup timed out.")), 15000);
        signal.addEventListener("abort", () => { clearTimeout(timer); reject(signal.reason); }, { once: true });
      }),
    ]);
    if (registration.scope !== scope || registration.active?.scriptURL !== new URL("sw.js", scope).href) {
      throw new Error("The offline worker could not take control.");
    }
    signal.throwIfAborted();
    // Publish the new generation in one write, only after all hashes pass.
    const index = await caches.open(prefix);
    await index.put(pointer, Response.json({ version: pack.version, cache, bytes }));
  } catch (error) {
    await caches.delete(cache);
    if (!old) await removePack();
    throw error;
  }
  await cleanPacks(cache);
}

const size = (bytes) => `${(bytes / 1e6).toFixed(1)} MB`;

export function initOffline(container, toast) {
  if (!container) return;
  const note = h("p", { class: "note", role: "status" }, "Checking offline files…");
  const install = h("button", { class: "button button-quiet", type: "button", disabled: true }, "Install offline");
  const remove = h("button", { class: "button button-quiet", type: "button", hidden: true }, "Remove");
  const revision = h("code");
  const details = h("details", { class: "offline-details" },
    h("summary", {}, "Package details"),
    h("p", {}, "The offline package includes Lite0 and MobileNet for Model Lab. Other models and the studio mask need a connection."),
    h("p", {}, "Shell revision ", revision),
    h("p", {}, "Lite0 SHA-256 ", h("code", {}, LITE0_SHA256)),
  );
  const progress = h("progress", { hidden: true, "aria-label": "Offline download" });
  container.replaceChildren(
    h("strong", {}, "Offline detection"),
    note,
    progress,
    details,
    h("div", { class: "offline-actions" }, install, remove),
  );
  if (!navigator.serviceWorker || !globalThis.caches || !crypto.subtle || !navigator.locks) {
    note.textContent = "Offline installation needs a supported browser and HTTPS or localhost.";
    install.hidden = details.hidden = true;
    return;
  }
  let current;
  let controller;
  const update = async () => {
    const saved = await activePack();
    remove.hidden = !saved;
    current = await getManifest().catch(() => null);
    const registration = saved && await navigator.serviceWorker.getRegistration(scope);
    revision.textContent = current?.version || saved?.version || "unavailable";
    const registered = registration?.scope === scope && registration.active?.scriptURL === new URL("sw.js", scope).href;
    const entries = saved && registered && await caches.has(saved.cache)
      ? await (await caches.open(saved.cache)).keys()
      : [];
    const ready = saved && current && saved.version === current.version &&
      entries.length === current.assets.length + RUNTIME_ASSETS.length + 1;
    const total = [...(current?.assets || []), ...RUNTIME_ASSETS].reduce((sum, asset) => sum + asset.bytes, 0);
    install.disabled = !current;
    install.hidden = Boolean(ready);
    install.textContent = saved ? "Update offline files" : "Install offline";
    note.textContent = ready
      ? `Lite0 · MediaPipe ${TASKS_VERSION} · ${size(saved.bytes)} verified at installation. Ready offline.`
      : !current ? "Connect to check for offline files."
      : saved ? "Offline files are outdated or incomplete. Reinstall while connected."
      : `Save the app, EfficientDet Lite0 and MediaPipe ${TASKS_VERSION} (${size(total)}). Media stays on this device.`;
  };
  const run = async (removing) => {
    if (controller) {
      controller.abort();
      return;
    }
    controller = new AbortController();
    const { signal } = controller;
    install.textContent = "Cancel";
    progress.value = 0;
    install.disabled = removing;
    remove.disabled = true;
    progress.hidden = removing;
    note.textContent = removing ? "Removing offline files…" : "Downloading and checking SHA-256 hashes…";
    try {
      await navigator.locks.request(prefix, { signal }, async () => {
        if (removing) await removePack();
        else await installPack(current, (loaded, total) => {
          progress.max = total;
          progress.value = loaded;
          note.textContent = `Verified ${size(loaded)} of ${size(total)}`;
        }, signal);
      });
      toast.ok(removing ? "Offline files removed" : "Offline detection installed");
    } catch (error) {
      const reason = error.name === "QuotaExceededError" ? "Storage is full. Free space and retry."
        : signal.aborted ? "Installation cancelled." : `Offline files unchanged. ${error.message}`;
      toast.error(reason);
    } finally {
      controller = null;
      progress.hidden = true;
      remove.disabled = false;
      await refresh();
    }
  };
  const refresh = () => update().catch(() => {
    note.textContent = "Storage unavailable. Check your browser’s site permissions.";
  });
  install.addEventListener("click", () => run(false));
  remove.addEventListener("click", () => run(true));
  refresh();
}
