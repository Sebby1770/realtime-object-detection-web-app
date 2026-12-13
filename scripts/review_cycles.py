"""Exercise source teardown across repeated Chrome video reviews without uploading media.

The app's scripted detector replaces only model execution. The video element,
frame extraction, scan worker, cancellation and overlay use production code.
"""

import argparse
import json
import subprocess
import sys
from contextlib import contextmanager
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]

# Keep the normal worker branch, with a local test pattern in both JS realms.
# Hold one preview reply per cycle so the seek overtakes inference. The worker
# deliberately pauses on slot 5 until termination, making cancellation repeatable.
SCRIPTED_MODEL = """
const pattern = createFakeEngine();
const detector = engineById("efficientdet-lite0");
Object.defineProperty(detector, "ready", { get: () => true });
let workerCalls = 0;
detector.detect = async (source, options) => {
  if (typeof document === "undefined") {
    if (++workerCalls === 6) await new Promise(() => {});
  } else if (window.checks.holdNext) {
    checks.holdNext = false;
    await new Promise(resolve => { checks.resume = resolve; });
    checks.resume = null;
    return [{label: "stale", confidence: 1, box: {x: 0, y: 0, width: 10, height: 10}}];
  }
  return pattern.detect(source, options);
};
"""

INSTRUMENT = """
const checks = window.checks = {
  urls: new Set(), workers: new Set(), frames: new Set(), videos: [],
  workerStarts: 0, workerStops: 0, opens: 0, releases: 0, messages: 0, reports: [],
};
const create = URL.createObjectURL.bind(URL);
const revoke = URL.revokeObjectURL.bind(URL);
URL.createObjectURL = file => {
  const url = create(file);
  checks.urls.add(url);
  checks.opens++;
  return url;
};
URL.revokeObjectURL = url => {
  if (checks.urls.delete(url)) checks.releases++;
  return revoke(url);
};
const element = document.createElement.bind(document);
document.createElement = (...args) => {
  const node = element(...args);
  if (node instanceof HTMLVideoElement) checks.videos.push(node);
  return node;
};
window.Worker = class extends Worker {
  constructor(...args) {
    super(...args);
    checks.workers.add(this);
    checks.workerStarts++;
    this.addEventListener("message", () => checks.messages++);
  }
  terminate() {
    if (checks.workers.delete(this)) checks.workerStops++;
    super.terminate();
  }
};
window.VideoFrame = class extends VideoFrame {
  constructor(...args) {
    super(...args);
    checks.frames.add(this);
  }
  close() { checks.frames.delete(this); super.close(); }
};
"""

OBSERVE_REPORTS = """
() => {
  const state = window.__rtd.state;
  let report = state.frameReport;
  Object.defineProperty(state, "frameReport", {
    get: () => report,
    set(value) {
      report = value;
      if (!value) return;
      checks.reports.push({
        name: value.source, run: value.sampled?.runId,
        stale: value.detections.some(d => d.label === "stale"),
        timeUs: value.sampled?.timeUs, seq: value.sampled?.seq
      });
    }
  });
}
"""


@contextmanager
def preview(url):
    if url:
        if urlsplit(url).hostname not in {"localhost", "127.0.0.1", "::1"}:
            raise ValueError("Use a loopback browser preview.")
        yield url
        return
    with subprocess.Popen(
        [sys.executable, "-S", "-m", "app", "--browser", "--port", "0"],
        cwd=ROOT,
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
        text=True,
    ) as server:
        try:
            yield server.stdout.readline().strip().split()[-1] + "/"
        finally:
            server.terminate()


def exercise(browser, url, cycles):
    page = browser.new_page(service_workers="block")
    page.set_default_timeout(12000)
    media = (ROOT / "static/samples/bench.mp4").read_bytes()
    registry = (ROOT / "static/engines/registry.js").read_text()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("websocket", lambda ws: errors.append("Unexpected socket " + ws.url))

    def intercept(route):
        request = route.request
        if request.method != "GET" or not request.url.startswith(url):
            errors.append("Unexpected request " + request.method + " " + request.url)
            route.abort()
        elif request.url.endswith("/static/engines/registry.js"):
            route.fulfill(body=registry + SCRIPTED_MODEL, content_type="text/javascript")
        else:
            route.continue_()

    page.route("**/*", intercept)
    page.add_init_script(INSTRUMENT)
    page.goto(url + "?debug")
    page.wait_for_function("window.__rtd?.state.engineId === 'efficientdet-lite0'")
    page.evaluate(OBSERVE_REPORTS)
    results = []
    run_ids = set()
    for number in range(1, cycles + 1):
        name = f"cycle-{number}.mp4"
        target = 1 + number % 16
        page.evaluate("() => { checks.holdNext = true; checks.messages = 0; checks.reports = []; }")
        page.set_input_files("#videoFile", {"name": name, "mimeType": "video/mp4", "buffer": media})
        page.wait_for_function("typeof checks.resume === 'function'")
        preview_id = page.evaluate("__rtd.state.source.runId")
        assert preview_id not in run_ids
        run_ids.add(preview_id)
        page.locator("#videoSeek").fill(str(target))
        page.wait_for_function(
            """t => {
              const v = __rtd.state.source.element;
              return !v.seeking && Math.abs(v.currentTime - t) < 0.001;
            }""",
            arg=target,
        )
        page.evaluate("checks.resume()")
        page.wait_for_function("__rtd.state.frameReport?.sampled?.id > 0")
        sample = page.evaluate("__rtd.state.frameReport.sampled")
        assert sample["runId"] == preview_id and sample["timeUs"] == target * 1_000_000, sample
        page.click("#rvScan")
        page.wait_for_function("checks.messages === 5 && __rtd.state.frameReport?.sampled?.seq !== undefined")
        scan_id = page.evaluate("__rtd.state.frameReport.sampled.runId")
        assert scan_id not in run_ids
        run_ids.add(scan_id)
        page.click("#rvCancel")
        expect(page.locator("#rvMessage")).to_contain_text("Paused.")
        expect(page.locator("#rvScan")).to_be_visible()
        assert page.evaluate("checks.workers.size === 0 && checks.urls.size === 1")
        page.click("#cameraToggle")
        page.wait_for_function("""() => {
          const state = __rtd.state;
          return !state.source && !state.frameReport && !state.detections.length && !state.inFlight &&
            !state.stream && !document.querySelector(".stage video:not(#video)") &&
            document.querySelector("#reviewTimeline").hidden && !checks.urls.size &&
            !checks.workers.size && !checks.frames.size &&
            checks.videos.every(v => v.paused && !v.isConnected && !v.getAttribute("src") && !v.srcObject);
        }""")
        result = page.evaluate("""() => {
          const { opens, releases, workerStarts, workerStops, reports, videos } = checks;
          const disposed = videos.length;
          checks.videos = [];
          return { opens, releases, workerStarts, workerStops, reports, disposed };
        }""")
        reports = result.pop("reports")
        assert all(r["name"] == name and not r["stale"] and r["run"] in {preview_id, scan_id} for r in reports), reports
        assert result["disposed"] == 2 and result["opens"] == result["releases"] == 2 * number, result
        assert result["workerStarts"] == result["workerStops"] == number, result
        assert not errors, errors
        results.append(dict(cycle=number, targetSec=target, previewTimeUs=sample["timeUs"], **result))
    page.close()
    return {"chrome": browser.version, "detector": "scripted", "cycles": results, "errors": errors}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", help="Existing loopback preview URL ending in a slash. Defaults to a private server.")
    parser.add_argument("--cycles", type=int, default=20)
    options = parser.parse_args()
    if options.cycles < 1:
        parser.error("Choose at least one cycle.")
    with preview(options.url) as origin, sync_playwright() as pw:
        chrome = pw.chromium.launch(channel="chrome")
        try:
            print(json.dumps(exercise(chrome, origin, options.cycles), indent=2))
        finally:
            chrome.close()
