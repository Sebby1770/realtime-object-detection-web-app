// Run after changing the app shell. The browser checks these exact bytes before
// switching versions. No API responses or user-provided files belong here.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const destination = "static/offline-manifest.json";
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
const paths = readdirSync(root + "static", { recursive: true })
  .map((file) => "static/" + file.replaceAll("\\", "/"))
  .filter((file) => file === "static/learn/earth-license.txt" || /\.(?:js|css|woff2|html|svg|jpg|png|webm|mp4|json)$/.test(file))
  .filter((file) => file !== destination && !/ \d+\./.test(file) && file !== "static/og.png");

const assets = ["./", "favicon.svg", ...paths.sort()].map((url) => {
  const data = readFileSync(root + (url === "./" ? "index.html" : url));
  return { url, bytes: data.length, sha256: digest(data) };
});
const version = digest(JSON.stringify(assets) + digest(readFileSync(root + "sw.js"))).slice(0, 16);
const output = JSON.stringify({ version, assets }, null, 2) + "\n";
if (process.argv.includes("--check")) {
  if (readFileSync(root + destination, "utf8") !== output) {
    console.error("Offline shell is stale. Run node scripts/offline-manifest.mjs");
    process.exitCode = 1;
  }
} else {
  writeFileSync(root + destination, output);
}
console.log(`Offline shell ${version} · ${assets.length} assets`);
