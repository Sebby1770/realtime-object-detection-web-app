"""Time the kitchen sample in a new Chrome profile. Run with the browser-only preview."""

import argparse
import hashlib
import json
import platform
import subprocess
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright

# At the debug hook, the registry is already in the module map. Hook the app’s
# loading flag synchronously so a fast local sample cannot outrun the import.
HOOKS = """
const mark = name => performance.mark(name);
Object.defineProperty(window, "__rtd", {
  configurable: true,
  async set(app) {
    Object.defineProperty(window, "__rtd", {value: app});
    mark("appBoot");
    let loading = app.state.engineLoading;
    Object.defineProperty(app.state, "engineLoading", {
      get: () => loading,
      set(value) {
        loading = value;
        mark(value ? "loadStart" : "modelReady");
      }
    });
    const status = document.getElementById("modelOverlayStatus");
    new MutationObserver(() => {
      if (status.textContent === "Downloading EfficientDet-Lite0") mark("createDetector");
    }).observe(status, {childList:true});
    const {engineById} = await import(new URL("static/engines/registry.js", location.href));
    const engine = engineById("efficientdet-lite0");
    const detect = engine.detect;
    engine.detect = async function(...args) {
      window.delegate = this.delegate;
      mark("inferenceStart");
      const result = await detect.apply(this, args);
      mark("inferenceEnd");
      return result;
    };
  }
});
const draw = CanvasRenderingContext2D.prototype.fillText;
CanvasRenderingContext2D.prototype.fillText = function(text, ...args) {
  draw.call(this, text, ...args);
  if (this.canvas.id !== "overlay" || !text.toLowerCase().startsWith("bottle ") || window.bottle) return;
  const frame = window.__rtd.state.frameReport;
  const found = frame?.detections.find(d => d.label === "bottle");
  if (!found || frame.engine !== "efficientdet-lite0") return;
  mark("overlayDrawn");
  window.bottle = { ...found, width:frame.frame_width, height:frame.frame_height };
  requestAnimationFrame(() => { mark("nextFrame"); window.measured = true; });
};
"""

TIMINGS = """
() => ({
  marks: Object.fromEntries(performance.getEntriesByType("mark").map(m => [m.name, m.startTime])),
  resources: performance.getEntriesByType("resource").map(r => ({
    url:r.name, start:r.startTime, end:r.responseEnd
  })),
  delegate, bottle,
})
"""


def bottle_iou(sample):
    """Compare to a hand-drawn reference rectangle on the 1100 × 720 kitchen image."""
    box = sample["box"]
    x = box["x"] * 1100 / sample["width"]
    y = box["y"] * 720 / sample["height"]
    w = box["width"] * 1100 / sample["width"]
    h = box["height"] * 720 / sample["height"]
    area = max(0, min(396, x + w) - max(290, x)) * max(0, min(364, y + h) - max(57, y))
    return area / (106 * 307 + w * h - area)


def run(browser, url):
    if urlsplit(url).hostname not in {"localhost", "127.0.0.1", "::1"}:
        raise ValueError("Run this check against a local preview.")
    page = browser.new_page(service_workers="block", viewport={"width": 1440, "height": 970})
    session = page.context.new_cdp_session(page)
    session.send("Network.enable")
    session.send("Network.setCacheDisabled", {"cacheDisabled": True})
    responses = {}
    errors = []
    page.on("response", lambda response: responses.update({response.url: response}))
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("requestfailed", lambda request: errors.append(f"{request.url} {request.failure}"))
    page.add_init_script(HOOKS)
    page.goto(url.rstrip("/") + "/?sample=kitchen&debug")
    page.wait_for_function(
        "window.measured || (window.__rtd && __rtd.state.engineId !== 'efficientdet-lite0')", timeout=90000
    )
    assert page.evaluate("!!window.measured"), "Chrome switched to a different detector."
    result = page.evaluate(TIMINGS)
    iou = bottle_iou(result["bottle"])
    assert iou >= 0.5, result["bottle"]
    marks = result["marks"]
    scripts = []
    downloads = []
    for entry in result["resources"]:
        location = urlsplit(entry["url"])
        if location.netloc == urlsplit(url).netloc:
            if location.path.endswith(".js"):
                scripts.append(entry)
            continue
        response = responses[entry["url"]]
        assert response.ok, entry
        body = response.body()
        downloads.append(
            {
                "url": entry["url"],
                "startMs": round(entry["start"], 2),
                "endMs": round(entry["end"], 2),
                "durationMs": round(entry["end"] - entry["start"], 2),
                "decodedBytes": len(body),
                "sha256": hashlib.sha256(body).hexdigest(),
            }
        )
    assert any(item["url"].endswith(".wasm") for item in downloads)
    weights = next(item for item in downloads if item["url"].endswith(".tflite"))
    image = next(r for name, r in responses.items() if name.endswith("/samples/kitchen.jpg"))
    image_hash = hashlib.sha256(image.body()).hexdigest()
    assert not errors, errors
    page.close()
    device = platform.machine()
    if platform.system() == "Darwin":
        device = subprocess.check_output(["sysctl", "-n", "machdep.cpu.brand_string"], text=True).strip()
    return {
        "device": device,
        "os": platform.platform(),
        "chrome": browser.version,
        "source": "kitchen.jpg",
        "sourceSha256": image_hash,
        "engine": "efficientdet-lite0",
        "delegate": result["delegate"],
        "method": [
            "Single headless Chrome run using a fresh profile. Browser cache disabled and service workers blocked.",
            "Loopback app. Runtime and weights fetched from their configured hosts without throttling.",
            "Navigation-relative marks track app boot, loading state, detector status and inference.",
            "Detector creation includes downloads. The post-fetch interval covers the tail of initialization only.",
            "Request durations may overlap. The initialization tail includes work until the loading flag clears.",
            "The next animation callback follows the first bottle label draw. It estimates a paint opportunity.",
        ],
        "sample": {**result["bottle"], "referenceXYWH": [290, 57, 106, 307], "iou": round(iou, 4)},
        "localModules": len(scripts),
        "metricsMs": {
            "navigationToBoot": round(marks["appBoot"], 2),
            "localModuleFetchSpan": round(max(s["end"] for s in scripts) - min(s["start"] for s in scripts), 2),
            "engineLoadIncludingDownloads": round(marks["modelReady"] - marks["loadStart"], 2),
            "createDetectorIncludingDownloads": round(marks["modelReady"] - marks["createDetector"], 2),
            "runtimeRequestsSum": round(sum(d["durationMs"] for d in downloads if d is not weights), 2),
            "weightsFetch": weights["durationMs"],
            "initializationAfterLastFetch": round(marks["modelReady"] - max(d["endMs"] for d in downloads), 2),
            "firstInference": round(marks["inferenceEnd"] - marks["inferenceStart"], 2),
            "navigationToLabelDraw": round(marks["overlayDrawn"], 2),
            "navigationToNextFrame": round(marks["nextFrame"], 2),
        },
        "marksMs": {key: round(value, 2) for key, value in marks.items()},
        "downloads": downloads,
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", default="http://127.0.0.1:8000/")
    args = parser.parse_args()
    with sync_playwright() as pw:
        chrome = pw.chromium.launch(channel="chrome")
        try:
            print(json.dumps(run(chrome, args.url), indent=2))
        finally:
            chrome.close()
