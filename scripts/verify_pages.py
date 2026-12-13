"""Exercise the exact static release layout on a throwaway loopback port."""

import argparse
import functools
import hashlib
import json
import shutil
import tempfile
import threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from playwright.sync_api import expect, sync_playwright
from review_acceptance import ROOT, exercise


class Server(ThreadingHTTPServer):
    request_queue_size = 128


class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def verify_preview(page, url):
    page.goto(url)
    expect(page.locator("#osdObjects")).to_have_text("3")
    expect(page.locator("#runtimeLocation")).to_have_text("Browser engine")
    preview = json.loads((ROOT / "static/samples/boulevard.json").read_bytes())
    digest = hashlib.sha256((ROOT / "static/samples/boulevard.jpg").read_bytes()).hexdigest()
    assert preview["sha256"] == digest
    assert preview["modelHash"] == page.evaluate(
        'async () => (await import("./static/offline-assets.js")).LITE0_SHA256'
    )
    car = page.locator("#detectionList button").first
    expect(car).to_contain_text("91%")
    car.click()
    expect(car).to_have_attribute("aria-pressed", "true")
    car.press("Escape")
    expect(car).to_have_attribute("aria-pressed", "false")
    page.locator("#quickLabels").click()
    expect(page.locator("#labelToggle")).not_to_be_checked()
    page.locator("#quickLabels").click()
    page.locator("#confidenceRange").fill("0.9")
    expect(page.locator("#osdObjects")).to_have_text("1")
    with page.expect_download() as download:
        page.locator("#frameExport").click()
    result = json.loads(download.value.path().read_bytes())
    assert result["prepared"] and result["sha256"] == digest
    assert [row["label"] for row in result["detections"]] == ["car"]
    page.locator("#panel-detect summary").filter(has_text="Overlay").click()
    page.locator("#privacyToggle").check(force=True)
    # The person is below the threshold now. Redaction still covers the centre of the box.
    assert page.locator("#previewOverlay").evaluate("""canvas => {
      const ctx = canvas.getContext("2d");
      return ctx.getImageData(canvas.width * .13, canvas.height * .55, 1, 1).data[3] === 255;
    }""")
    page.locator("#privacyToggle").uncheck(force=True)
    page.locator("#confidenceRange").fill("0.35")
    page.set_viewport_size({"width": 375, "height": 812})
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    page.set_viewport_size({"width": 1280, "height": 900})


def verify(browser, url):
    page = browser.new_page()
    bad = []
    page.on("pageerror", lambda exc: bad.append(str(exc)))
    def check_response(response):
        # A static origin has no optional FastAPI capability endpoint.
        if response.url == url + "health" and response.status == 404:
            return
        if response.status >= 400:
            bad.append((response.url, response.status))

    page.on("response", check_response)
    page.on("request", lambda r: bad.append(r.url) if r.url.startswith("http") and not r.url.startswith(url) else None)
    verify_preview(page, url)
    page.goto(url + "?demo=bench")
    page.wait_for_selector("#rvEvents .rv-match")
    result = page.evaluate("""async () => {
      const manifest = await (await fetch("./static/offline-manifest.json")).json();
      for (const entry of manifest.assets) {
        const response = await fetch(entry.url, {cache:"no-store"});
        const bytes = await response.arrayBuffer();
        const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
        const hex = Array.from(hash, n => n.toString(16).padStart(2,"0")).join("");
        if (!response.ok || bytes.byteLength !== entry.bytes || hex !== entry.sha256) {
          throw new Error("Wrong release asset " + entry.url);
        }
      }
      const module = document.querySelector('script[src*="static/app.js"]');
      return {shell:manifest.version, assets:manifest.assets.length, version:new URL(module.src).searchParams.get("v")};
    }""")
    assert not bad, bad
    assert result["version"] == json.loads((ROOT / "package.json").read_text())["version"]
    assert result["shell"] == json.loads((ROOT / "static/offline-manifest.json").read_text())["version"]
    assert "2 matched" in page.inner_text("#rvCount")
    page.close()
    print(json.dumps(result), flush=True)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--browser", choices=["chrome", "webkit", "firefox"], default="chrome")
    parser.add_argument("--scan", action="store_true", help="Also scan the file with a fresh model download")
    options = parser.parse_args()
    with tempfile.TemporaryDirectory() as folder, sync_playwright() as pw:
        prefix = "realtime-object-detection-web-app"
        site = Path(folder) / "site" / prefix
        shutil.copytree(ROOT / "static", site / "static")
        for item in ["index.html", "favicon.svg", "sw.js", "LICENSE", ".nojekyll"]:
            shutil.copy(ROOT / item, site / item)
        handler = functools.partial(QuietHandler, directory=str(site.parent))
        with Server(("127.0.0.1", 0), handler) as http:
            threading.Thread(target=http.serve_forever, daemon=True).start()
            try:
                browser = pw.chromium.launch(channel="chrome") if options.browser == "chrome" else (
                    getattr(pw, options.browser).launch()
                )
                url = f"http://127.0.0.1:{http.server_port}/{prefix}/"
                verify(browser, url)
                exercise(browser, url, Path(folder), scan=options.scan)
                browser.close()
            finally:
                http.shutdown()
    print("Verified staged release and review in", options.browser)


if __name__ == "__main__":
    main()
