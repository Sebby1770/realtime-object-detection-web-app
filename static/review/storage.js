// A checkpoint is one transaction. A crash or quota error cannot advance the
// manifest past the last fully committed observation chunk.
export const CHUNK_SIZE = 25;
const DATABASE = "realtime-detection-review-v1";
const DAY_MS = 86_400_000;

export function estimateRunBytes(total, candidatesPerFrame = 20) {
  // Includes space for the manifest and per-slot metadata. Detection density,
  // browser serialization and reviewer edits can change the actual size.
  return Math.ceil(4096 + Math.max(0, total) * (384 + Math.max(0, candidatesPerFrame) * 144));
}

export async function storageEstimate() {
  try {
    const { usage, quota } = await navigator.storage.estimate();
    if (Number.isFinite(usage) && Number.isFinite(quota)) {
      return { usage, quota, available: Math.max(0, quota - usage) };
    }
  } catch {
    // Private browsing and embedded contexts may withhold storage statistics.
  }
  return null;
}

function openDatabase() {
  return new Promise((resolve, reject) => {
    if (!globalThis.indexedDB) throw new Error("Browser storage is unavailable. Use a temporary session.");
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore("runs", { keyPath: "id" });
      request.result.createObjectStore("chunks", { keyPath: ["id", "offset"] });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function chunksFor(id) {
  return IDBKeyRange.bound([id, 0], [id, Number.MAX_SAFE_INTEGER]);
}

async function transaction(work) {
  const db = await openDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(["runs", "chunks"], "readwrite");
      let result;
      let cause;
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => reject(cause || tx.error || new Error("Local save interrupted."));
      tx.onerror = (event) => { cause ||= event.target.error; };

      // Enqueue dependent requests in the success event, while the transaction
      // is still active (including browsers that close it between awaits).
      function read(request, handler) {
        request.onsuccess = () => {
          try {
            result = handler(request.result);
          } catch (error) {
            cause = error;
            tx.abort();
          }
        };
      }
      work(tx.objectStore("runs"), tx.objectStore("chunks"), read);
    });
  } finally {
    db.close();
  }
}

/** Explicit opt-in. Observations are append-only. Review decisions live in the manifest. */
export async function saveRun(run, { days = 7 } = {}) {
  const { observations, ...metadata } = run;
  if (!run.id || !Array.isArray(observations) || !Number.isFinite(days) || days <= 0) {
    throw new Error("Invalid local review or retention period.");
  }
  const completed = observations.length;
  const revision = (run.storageRevision ?? 0) + 1;
  const updatedAt = Date.now();
  const record = { ...metadata, completed, updatedAt, expiresAt: updatedAt + days * DAY_MS, storageRevision: revision };
  await transaction((runs, chunks, read) => {
    read(runs.get(run.id), (old) => {
      if (old?.storageRevision !== metadata.storageRevision || old?.completed > completed ||
          (old && old.source.fingerprint !== metadata.source.fingerprint)) {
        throw new Error("This saved run changed or was deleted. Reopen the latest local copy.");
      }
      const from = Math.floor((old?.completed ?? 0) / CHUNK_SIZE) * CHUNK_SIZE;
      for (let offset = from; offset < completed; offset += CHUNK_SIZE) {
        chunks.put({ id: run.id, offset, samples: observations.slice(offset, Math.min(offset + CHUNK_SIZE, completed)) });
      }
      runs.put(record);
    });
  });
  Object.assign(run, { updatedAt, expiresAt: record.expiresAt, storageRevision: revision });
  return record;
}

function remove(runs, chunks, id) {
  runs.delete(id);
  chunks.delete(chunksFor(id));
}

export async function deleteRun(id) {
  return transaction((runs, chunks) => remove(runs, chunks, id));
}

export async function listRuns() {
  return transaction((runs, chunks, read) => {
    read(runs.getAll(), (records) => {
      const now = Date.now();
      return records.filter(({ id, expiresAt }) => {
        if (expiresAt > now) return true;
        remove(runs, chunks, id);
        return false;
      }).sort((a, b) => b.updatedAt - a.updatedAt);
    });
  });
}

export async function loadRun(id) {
  return transaction((runs, chunks, read) => {
    read(runs.get(id), (run) => {
      if (!run) return null;
      if (run.expiresAt <= Date.now()) {
        remove(runs, chunks, id);
        return null;
      }
      read(chunks.getAll(chunksFor(id)), (records) => {
        const observations = [];
        for (const { offset, samples } of records) {
          if (offset !== observations.length) throw new Error("Missing local review chunk.");
          observations.push(...samples);
        }
        if (observations.length !== run.completed) throw new Error("Incomplete local review checkpoint.");
        return { ...run, observations };
      });
    });
  });
}
