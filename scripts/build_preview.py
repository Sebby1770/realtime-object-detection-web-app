"""Rebuild saved sample detections with Python Playwright and installed Chrome.

Run `python3 scripts/build_preview.py` followed by `node scripts/offline-manifest.mjs`.
Pass `--scenes desk street` to rebuild only those previews. Generation requires
network access for the pinned detector. Viewing the previews works offline.
"""

import argparse
import hashlib
import json
import subprocess
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
SAMPLES = ROOT / "static" / "samples"
SCENES = ("coast", "boulevard", "desk", "kitchen", "street")


def detect(url, scenes):
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome")
        page = browser.new_page(service_workers="block")
        # Establish the local origin without starting the app or loading any saved results.
        page.goto(url + "/static/offline-assets.js")
        model_url = page.evaluate("async () => (await import('/static/offline-assets.js')).LITE0_URL")
        with page.expect_response(model_url, timeout=90000) as response:
            results = page.evaluate("""async scenes => {
              const {engineById} = await import("/static/engines/registry.js");
              const {LITE0_SHA256} = await import("/static/offline-assets.js");
              const engine = engineById("efficientdet-lite0");
              const canvas = document.createElement("canvas");
              const results = {};
              for (const scene of scenes) {
                const response = await fetch("/static/samples/" + scene + ".jpg");
                if (!response.ok) throw new Error("Cannot load " + scene);
                const jpeg = await response.blob();
                const digest = await crypto.subtle.digest("SHA-256", await jpeg.arrayBuffer());
                const sha256 = Array.from(new Uint8Array(digest), x => x.toString(16).padStart(2, "0")).join("");
                const image = new Image();
                image.src = URL.createObjectURL(jpeg);
                await image.decode();
                const width = canvas.width = image.naturalWidth;
                const height = canvas.height = image.naturalHeight;
                canvas.getContext("2d").drawImage(image, 0, 0);
                URL.revokeObjectURL(image.src);
                const detections = await engine.detect(canvas, {confidence: 0.05});
                results[scene] = {engine:engine.id, width, height, modelHash:LITE0_SHA256, detections, sha256};
              }
              return results;
            }""", scenes)
        model_hash = hashlib.sha256(response.value.body()).hexdigest()
        browser.close()
    for scene, result in results.items():
        if result["modelHash"] != model_hash:
            raise RuntimeError("The downloaded detector does not match the pinned hash.")
        if result["sha256"] != hashlib.sha256((SAMPLES / f"{scene}.jpg").read_bytes()).hexdigest():
            raise RuntimeError(f"The served sample does not match the source image for {scene}.")
    return results


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--scenes", choices=SCENES, nargs="+", default=SCENES)
    args = parser.parse_args()
    with subprocess.Popen(
        [sys.executable, "-S", "-m", "app", "--browser", "--port", "0"],
        cwd=ROOT,
        stdout=subprocess.PIPE,
        text=True,
    ) as server:
        try:
            previews = detect(server.stdout.readline().strip().split()[-1], args.scenes)
        finally:
            server.terminate()
    for scene, preview in previews.items():
        path = SAMPLES / f"{scene}.json"
        content = json.dumps(preview, indent=2) + "\n"
        if not path.exists() or path.read_text() != content:
            path.write_text(content)
        print(f"{scene} at 35%:", [d["label"] for d in preview["detections"] if d["confidence"] >= 0.35])
