"""Rebuild the Boulevard preview with Python Playwright and installed Chrome.

Run `python3 scripts/build_preview.py` followed by `node scripts/offline-manifest.mjs`.
Only the generator downloads the pinned detector. Viewing the preview works offline.
"""

import hashlib
import json
import subprocess
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
IMAGE = ROOT / "static" / "samples" / "boulevard.jpg"


def detect(url):
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome")
        page = browser.new_page(service_workers="block")
        # Load the image without starting the app, so the preview cannot feed its own results back.
        source = page.goto(url + "/static/samples/boulevard.jpg")
        if not source or not source.ok or source.body() != IMAGE.read_bytes():
            raise RuntimeError("The served sample does not match the source image.")
        model_url = page.evaluate("async () => (await import('/static/offline-assets.js')).LITE0_URL")
        with page.expect_response(model_url, timeout=90000) as response:
            result = page.evaluate("""async () => {
              const {engineById} = await import("/static/engines/registry.js");
              const {LITE0_SHA256} = await import("/static/offline-assets.js");
              const image = document.querySelector("img");
              await image.decode();
              const canvas = document.createElement("canvas");
              canvas.width = image.naturalWidth;
              canvas.height = image.naturalHeight;
              canvas.getContext("2d").drawImage(image, 0, 0);
              const engine = engineById("efficientdet-lite0");
              const detections = await engine.detect(canvas, {confidence: 0.05});
              return {engine:engine.id, width:canvas.width, height:canvas.height, modelHash:LITE0_SHA256, detections};
            }""")
        if hashlib.sha256(response.value.body()).hexdigest() != result["modelHash"]:
            raise RuntimeError("The downloaded detector does not match the pinned hash.")
        result["sha256"] = hashlib.sha256(source.body()).hexdigest()
        browser.close()
        return result


if __name__ == "__main__":
    with subprocess.Popen(
        [sys.executable, "-S", "-m", "app", "--browser", "--port", "0"],
        cwd=ROOT,
        stdout=subprocess.PIPE,
        text=True,
    ) as server:
        try:
            preview = detect(server.stdout.readline().strip().split()[-1])
        finally:
            server.terminate()
    IMAGE.with_suffix(".json").write_text(json.dumps(preview, indent=2) + "\n")
    print("Preview at 35%:", [d["label"] for d in preview["detections"] if d["confidence"] >= 0.35])
