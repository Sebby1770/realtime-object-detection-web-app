import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { COPILOT_STORE, migrateCopilot, outboundHistory } from "../static/copilot.js";
import { RUNTIME_ASSETS, EMBEDDER, LITE0_SHA256, LITE0_URL } from "../static/offline-assets.js";
import { verifyBytes } from "../static/offline.js";

test("migration drops keys and standing attachment grants without losing model preferences", () => {
  const map = new Map([[COPILOT_STORE, JSON.stringify({
    keys: { grok: "sensitive", anthropic: "sensitive" }, attachFrame: true, useScene: true,
    provider: "anthropic", models: { anthropic: "example" }, thread: [{ role: "user", content: "text" }],
  })]]);
  const storage = { getItem: (k) => map.get(k), removeItem: (k) => map.delete(k), setItem: (k, v) => map.set(k, v) };
  const safe = migrateCopilot(storage);
  assert.deepEqual(migrateCopilot(storage), safe);
  assert.equal(safe.provider, "anthropic");
  assert.equal(safe.models.anthropic, "example");
  assert.equal(safe.thread[0].content, "text");
  assert.doesNotMatch(map.get(COPILOT_STORE), /keys|sensitive|attachFrame|useScene/);
  map.set(COPILOT_STORE, '{"keys":{"openai":"old"}}');
  migrateCopilot({ ...storage, setItem: () => { throw new Error("quota"); } });
  assert.equal(map.has(COPILOT_STORE), false);
});

test("blocked storage never hydrates an old key", () => {
  const result = migrateCopilot({ getItem: () => '{"keys":{"openai":"old"}}' });
  assert.equal(result.migrationBlocked, true);
  assert.equal(result.keys, undefined);
  assert.deepEqual(migrateCopilot(undefined).thread, []);
});

test("outbound history matches relay limits, whitespace and role merging, excluding former stills", () => {
  const text = "  two   words\r\n\n\nnext";
  assert.deepEqual(outboundHistory([
    { role: "assistant", content: "orphan" },
    { role: "user", content: text, image: true },
    { role: "user", content: "again" },
  ]), [{ role: "user", content: "two words\n\nnext\nagain" }]);
  const rows = Array.from({ length: 14 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", content: "😃".repeat(4200) }));
  const outbound = outboundHistory(rows);
  assert.equal(outbound.length, 12);
  assert.equal(Array.from(outbound[0].content).length, 4000);
});

test("offline model, WASM and scripts use distinct pinned hashes", () => {
  assert.equal(new Set(RUNTIME_ASSETS.map((asset) => asset.url)).size, 9);
  assert.ok(RUNTIME_ASSETS.includes(EMBEDDER));
  assert.equal(RUNTIME_ASSETS.find((asset) => asset.url === LITE0_URL).sha256, LITE0_SHA256);
  for (const asset of RUNTIME_ASSETS) {
    assert.match(asset.sha256, /^[0-9a-f]{64}$/);
    assert.ok(asset.bytes > 0);
    assert.match(asset.url, /^https:\/\/(cdn.jsdelivr.net|storage.googleapis.com)\//);
  }
});

test("the shell verifies size and SHA-256 and fails closed on corruption", async () => {
  const pack = JSON.parse(readFileSync(new URL("../static/offline-manifest.json", import.meta.url)));
  const asset = pack.assets.find((item) => item.url === "static/samples/desk.jpg");
  const bytes = readFileSync(new URL("../" + asset.url, import.meta.url));
  await verifyBytes(bytes, asset);
  await assert.rejects(verifyBytes(bytes, { ...asset, bytes: bytes.length + 1 }), /Integrity/);
  bytes[15] ^= 1;
  await assert.rejects(verifyBytes(bytes, asset), /Integrity/);
});
